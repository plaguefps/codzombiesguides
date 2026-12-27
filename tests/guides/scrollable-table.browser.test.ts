import { it } from "@effect/vitest"
import { Array as Arr, Effect, Layer, Option, Schema } from "effect"
import { Component } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { BrowserCase, TestMediaQueries } from "effect/ui/html/testing"
import { Case } from "effect/ui/testing"
import { describe, expect, vi } from "vite-plus/test"
import { ScrollableTable } from "@/guides/scrollable-table"
import { REDUCED_MOTION } from "@/utils/constants"

const TABLE_WIDTH = 1000

const Page = Html.component({
	name: "Page",
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: $ => $.model,
	view: h =>
		ScrollableTable(h, {
			slots: {
				table: h.table
					.style({ display: "block", width: `${TABLE_WIDTH}px` })
					.children(h.tbody.children(h.tr.children(h.td.children("Perk")))),
			},
		}),
})

const openTable = Effect.fnUntraced(function* ({ width }: { readonly width: number }) {
	const media = TestMediaQueries.make()
	media.set(REDUCED_MOTION, true)

	const container = document.createElement("div")
	container.style.width = `${width}px`
	document.body.append(container)

	const FakedPage = Page.pipe(
		Component.provide(Layer.succeed(HtmlSubscription.MediaQueries, media)),
	)

	yield* BrowserCase.mount(Case.make(FakedPage, { table: { props: {} } }).table, container)

	const box = container.querySelector("table")?.parentElement

	if (box == null) throw new Error("The table is missing its box")
	// The site's stylesheet isn't loaded here.
	box.style.overflowX = "auto"

	const arrows = () => Array.from(container.querySelectorAll("button"))

	const arrow = (name: string) =>
		Option.getOrThrowWith(
			Arr.findFirst(arrows(), button => button.textContent === name),
			() => new Error(`There is no arrow named ${name}`),
		)

	/** The arrows that lead to more of the table. */
	const open = () =>
		Arr.flatMap(arrows(), button =>
			button.getAttribute("aria-disabled") === "true" ? [] : [button.textContent],
		)

	const expectOpen = (names: ReadonlyArray<string>) =>
		Effect.promise(() => vi.waitFor(() => expect(open()).toEqual(names)))

	return { container, box, arrows, arrow, expectOpen }
})

const LEFT = "Scroll table left"

const RIGHT = "Scroll table right"

describe("ScrollableTable", () => {
	it.effect("offers only the arrows that lead to more of the table", () =>
		Effect.gen(function* () {
			const { box, arrow, expectOpen } = yield* openTable({ width: 500 })
			yield* expectOpen([RIGHT])

			arrow(RIGHT).click()
			yield* expectOpen([LEFT, RIGHT])
			expect(box.scrollLeft).toBe(400)

			arrow(RIGHT).click()
			yield* expectOpen([LEFT])
			expect(box.scrollLeft).toBe(TABLE_WIDTH - 500)

			arrow(LEFT).click()
			arrow(LEFT).click()
			yield* expectOpen([RIGHT])
			expect(box.scrollLeft).toBe(0)
		}),
	)

	it.effect("follows a swipe", () =>
		Effect.gen(function* () {
			const { box, expectOpen } = yield* openTable({ width: 500 })
			yield* expectOpen([RIGHT])

			box.scrollLeft = 200
			yield* expectOpen([LEFT, RIGHT])

			box.scrollLeft = TABLE_WIDTH
			yield* expectOpen([LEFT])
		}),
	)

	it.effect("keeps the focus on an arrow that reaches the end", () =>
		Effect.gen(function* () {
			const { arrow, expectOpen } = yield* openTable({ width: 900 })
			yield* expectOpen([RIGHT])

			const right = arrow(RIGHT)
			right.focus()
			right.click()
			yield* expectOpen([LEFT])
			expect(document.activeElement).toBe(right)
		}),
	)

	it.effect("has arrows only while the table is too wide for the page", () =>
		Effect.gen(function* () {
			const { container, arrows, expectOpen } = yield* openTable({ width: 500 })
			yield* expectOpen([RIGHT])

			container.style.width = `${TABLE_WIDTH + 100}px`
			yield* Effect.promise(() => vi.waitFor(() => expect(arrows()).toEqual([])))

			container.style.width = "500px"
			yield* expectOpen([RIGHT])
		}),
	)
})
