import { cn } from "cn"
import { Effect, Option, Schema, Stream } from "effect"
import { Command, Mount, Renderer, UiSchema } from "effect/ui"
import { Html, HtmlMount, HtmlSubscription } from "effect/ui/html"
import { ChevronLeft, ChevronRight } from "lucide"
import { Icon } from "@/components/icons/icon"
import { Button } from "@/components/ui/button"
import { REDUCED_MOTION } from "@/utils/constants"

/** Where the reader is across a table. `none` when all of it fits. */
const Position = Schema.Literals(["none", "start", "middle", "end"])

const Direction = Schema.Literals(["left", "right"])

type Direction = typeof Direction.Type

const Message = UiSchema.TaggedEnum({
	Moved: { position: Position },
	PressedArrow: { direction: Direction },
})

/** The padding of a cell in pixels. With no more than this left to scroll, all the text already shows. */
const SLACK = 8

/** How much of the visible width one press scrolls. The rest stays, so the reader keeps their place. */
const STEP = 0.8

const positionOf = ({ scrollLeft, scrollWidth, clientWidth }: HTMLElement) => {
	const hidden = scrollWidth - clientWidth

	if (hidden <= SLACK) return "none"

	if (scrollLeft <= SLACK) return "start"

	return scrollLeft >= hidden - SLACK ? "end" : "middle"
}

/** Reports where a box is scrolled to, measured again when it scrolls or when it or its table changes size. */
const WatchPosition = Mount.makeStream("WatchPosition", {}, (box: HTMLElement) =>
	Stream.mergeAll(
		[
			Stream.fromEventListener(box, "scroll", { passive: true }),
			HtmlMount.size(box),
			...Array.from(box.children, HtmlMount.size),
		],
		{ concurrency: "unbounded" },
	).pipe(
		Stream.map(() => positionOf(box)),
		Stream.changes,
	),
)

const Box = Html.ref("Box", "div")

const ScrollTable = Command.make(
	"ScrollTable",
	{ args: { direction: Direction } },
	Effect.fnUntraced(function* ({ direction }) {
		const media = yield* HtmlSubscription.MediaQueries
		const box = yield* Renderer.Refs.use(refs => refs.lookup(Box))

		if (Option.isNone(box)) return

		box.value.scrollBy({
			left: box.value.clientWidth * (direction === "left" ? -STEP : STEP),
			behavior: media.matches(REDUCED_MOTION) === true ? "auto" : "smooth",
		})
	}),
)

/**
 * Draws a table that scrolls sideways when it is too wide, with an arrow on each side that has more of
 * it. A touch screen gets no arrows, as a swipe does the same.
 */
export const ScrollableTable = Html.component({
	name: "ScrollableTable",
	slots: ["table"],
	model: Position,
	message: Message,
	restore: false,
}).make({
	init: () => "none",
	update: {
		Moved: (_, { position }) => position,
		PressedArrow: ($, { direction }) => $.run(ScrollTable.make({ direction }).pipe(Command.asNoop)),
	},
	view: (h, position) => {
		const arrow = (direction: Direction) => {
			const isLeft = direction === "left"
			const isDone = position === (isLeft ? "start" : "end")

			return (
				Button(h, {
					size: "icon",
					// Clear of the header and the contents bar. A keyboard user still sees a focused arrow at its end.
					class: cn(
						"pointer-events-auto sticky top-32 bottom-4 touch-manipulation rounded-full aria-disabled:pointer-events-none aria-disabled:opacity-50 aria-disabled:not-focus-visible:opacity-0",
					),
				})
					// Not `disabled` or removed, which would drop the focus at either end.
					.attrs({
						"aria-disabled": isDone ? "true" : undefined,
						tabindex: isDone ? "-1" : undefined,
					})
					.on("click", Message.PressedArrow({ direction }))
					.children(
						Icon(h, isLeft ? ChevronLeft : ChevronRight),
						h.span.class(cn("sr-only")).children(`Scroll table ${direction}`),
					)
			)
		}

		return h.div
			.class(
				// Not `overflow-hidden`, which would keep the arrows from sticking to the screen.
				cn("relative my-8 overflow-clip rounded-lg border shadow-xl dark:shadow-none"),
			)
			.children(
				h.div
					.ref(Box)
					.class(
						cn(
							"scroll-fade-x overflow-x-auto",
							// Keeps the height of the scrollbar, so the page below doesn't move.
							position !== "none" && "pointer-fine:[scrollbar-color:transparent_transparent]",
						),
					)
					.onMount(WatchPosition().pipe(Mount.map(position => Message.Moved({ position }))))
					.children(h.slots.table),
				position !== "none" &&
					h.div
						.class(
							cn(
								"pointer-events-none absolute inset-0 z-10 flex items-center justify-between px-2 pointer-coarse:hidden",
							),
						)
						.children(arrow("left"), arrow("right")),
			)
	},
})
