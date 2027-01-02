import {
	Array as Arr,
	Effect,
	Number as Num,
	Option,
	pipe,
	Queue,
	Schema,
	Stream,
	String as Str,
} from "effect"
import { Mount } from "effect/ui"
import { PASSAGE_LIMIT } from "@/forms/schemas"

/** Text selected in a guide, and where its button goes, in pixels from the element that watches. */
export const SelectedPassage = Schema.Struct({
	text: Schema.String,
	headingId: Schema.NullOr(Schema.String),
	x: Schema.Finite,
	y: Schema.Finite,
})

export type SelectedPassage = typeof SelectedPassage.Type

/** A selection has to rest this long, as every step of a finger or a held arrow key changes it. */
const SETTLES_IN = "200 millis"

/** Half the button's width and the edge it keeps from the sides of the screen. */
const HALF_BUTTON = 72

/** Its height on a touch screen, and the edge it keeps from the bottom. */
const BUTTON_HEIGHT = 56

/** The room under the selection. On a touch screen its handle hangs there, about 10 pixels tall. */
const GAP = { fine: 6, coarse: 14 }

/** The `id` of the last heading of the guide that starts before a node. */
export const headingBefore = (body: Element, node: Node): string | null =>
	pipe(
		Arr.fromIterable(body.querySelectorAll("h2[id], h3[id], h4[id]")),
		Arr.filter(
			heading =>
				heading.contains(node) ||
				(heading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
		),
		headings => headings.at(-1)?.id ?? null,
	)

const oneLine = (text: string) => pipe(text, Str.replace(/\s+/g, " "), Str.trim)

/** Cut between characters, so an emoji at the limit goes whole. */
const quoteOf = (text: string) => {
	if (text.length <= PASSAGE_LIMIT) return text

	const kept = Str.takeLeft(PASSAGE_LIMIT - 1)(text)

	return `${Str.replace(/[\uD800-\uDBFF]$/, "")(kept)}…`
}

/**
 * The selected range, if all its text is in the guide. A triple click on the last paragraph ends at
 * the start of whatever follows the guide, which adds no text.
 */
const rangeWithin = (body: Element, selection: Selection) => {
	if (selection.rangeCount === 0 || selection.isCollapsed) return null

	const range = selection.getRangeAt(0)
	const inside = body.ownerDocument.createRange()
	inside.selectNodeContents(body)

	if (range.compareBoundaryPoints(Range.START_TO_START, inside) < 0) return null

	if (range.compareBoundaryPoints(Range.END_TO_END, inside) <= 0) return range

	if (range.compareBoundaryPoints(Range.END_TO_START, inside) >= 0) return null
	inside.setStart(range.startContainer, range.startOffset)

	return oneLine(inside.toString()) === oneLine(range.toString()) ? inside : null
}

/** What is selected in the guide now, with its button under the end of it. */
const readPassage = (anchor: Element, body: Element) => {
	const selection = body.ownerDocument.getSelection()
	const range = selection === null ? null : rangeWithin(body, selection)

	if (selection === null || range === null) return null

	const text = oneLine(selection.toString())

	const lastLine = pipe(
		Arr.fromIterable(range.getClientRects()),
		Arr.filter(({ width }) => width > 0),
	).at(-1)

	if (text === "" || lastLine === undefined) return null

	const { innerWidth, innerHeight } = window
	const { top } = range.getBoundingClientRect()
	const origin = anchor.getBoundingClientRect()
	const isCoarse = window.matchMedia("(pointer: coarse)").matches
	const under = lastLine.bottom + GAP[isCoarse ? "coarse" : "fine"]
	const lowest = innerHeight - BUTTON_HEIGHT

	const center = Num.clamp(lastLine.right, {
		minimum: HALF_BUTTON,
		maximum: innerWidth - HALF_BUTTON,
	})

	return {
		range,
		passage: {
			text: quoteOf(text),
			headingId: headingBefore(body, range.startContainer),
			x: Math.round(center - origin.left),
			// A selection longer than the screen keeps its button on it.
			y: Math.round((top < lowest ? Math.min(under, lowest) : under) - origin.top),
		},
	}
}

/** Events of the page in the order they happen, which streams merged from one each don't keep. */
const listen = (document: Document, types: ReadonlyArray<string>) =>
	Stream.callback<Event>(queue =>
		Effect.forEach(
			types,
			type =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const target = type === "resize" ? document.defaultView : document
						const send = (event: Event) => Queue.offerUnsafe(queue, event)
						target?.addEventListener(type, send, { capture: true, passive: true })

						return { target, send }
					}),
					({ target, send }) =>
						Effect.sync(() => target?.removeEventListener(type, send, { capture: true })),
				),
			{ concurrency: 1, discard: true },
		),
	)

/** Whether something outside every dialog has the focus. */
const isFocusInPage = ({ activeElement, body }: Document) =>
	activeElement !== null &&
	activeElement !== body &&
	activeElement.closest('[role="dialog"]') === null

/**
 * Reports what is selected in the guide with the id `bodyId`, and null once nothing is. While
 * `isPaused`, as when a dialog takes the focus and the selection with it, it reports nothing, and
 * then puts the selection back.
 */
export const WatchSelection = Mount.makeStream(
	"WatchSelection",
	{ args: { bodyId: Schema.String, isPaused: Schema.Boolean } },
	(anchor: HTMLElement, { bodyId, isPaused }, changes) =>
		Stream.callback<SelectedPassage | null>(
			Effect.fnUntraced(function* (queue) {
				const document = anchor.ownerDocument
				const body = document.getElementById(bodyId)

				if (body === null) return

				let paused = isPaused
				let pressed: "page" | "button" | null = null
				let selected: Range | null = null

				const report = () => {
					if (paused || pressed !== null) return
					const found = readPassage(anchor, body)
					selected = found?.range.cloneRange() ?? null
					Queue.offerUnsafe(queue, found?.passage ?? null)
				}

				yield* listen(document, [
					"selectionchange",
					"pointerdown",
					"pointerup",
					"pointercancel",
					"scroll",
					"resize",
				]).pipe(
					// The server's page can be read, and selected, before its code runs.
					Stream.prepend([new Event("start")]),
					Stream.tap(({ type, target }) =>
						Effect.sync(() => {
							if (type === "pointerdown")
								pressed = target instanceof Node && anchor.contains(target) ? "button" : "page"
							else if (type === "pointerup" || type === "pointercancel") pressed = null
							else if (
								type === "selectionchange" &&
								pressed !== "button" &&
								!paused &&
								document.getSelection()?.isCollapsed !== false
							) {
								selected = null
								Queue.offerUnsafe(queue, null)
							}
						}),
					),
					Stream.debounce(SETTLES_IN),
					Stream.runForEach(() => Effect.sync(report)),
					Effect.forkScoped,
				)

				yield* Stream.runForEach(
					changes,
					Effect.fnUntraced(function* ({ isPaused }) {
						const wasPaused = paused
						paused ||= isPaused

						if (isPaused || !wasPaused) return

						// The dialog gives the focus back as it leaves, which clears the selection. It does so
						// in a frame of its own, which a slow or hidden page can take seconds to draw.
						const next = isFocusInPage(document)
							? Option.none<Event>()
							: yield* listen(document, ["focusin", "pointerdown"]).pipe(Stream.runHead)

						paused = false

						if (Option.exists(next, ({ type }) => type === "pointerdown")) return
						const selection = document.getSelection()

						if (selected !== null && selection?.isCollapsed !== false) {
							selection?.removeAllRanges()
							selection?.addRange(selected)
						}

						report()
					}),
				).pipe(Effect.forkScoped)
			}),
		).pipe(Stream.changes),
)
