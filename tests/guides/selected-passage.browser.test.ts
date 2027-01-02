import type { SelectedPassage } from "@/guides/selected-passage"
import { describe, it } from "@effect/vitest"
import { Array as Arr, Effect, Predicate, Queue, Stream, String as Str } from "effect"
import { TestClock } from "effect/testing"
import { Mount } from "effect/ui"
import { afterEach, beforeEach, expect } from "vite-plus/test"
import { PASSAGE_LIMIT } from "@/forms/schemas"
import { WatchSelection } from "@/guides/selected-passage"

/** Longer than a selection has to rest. */
const settled = Effect.sleep("350 millis")

let page: HTMLElement

beforeEach(() => {
	page = document.createElement("div")
	page.innerHTML = `
		<div id="anchor" tabindex="-1"></div>
		<p id="before">Before the guide</p>
		<div id="guide">
			<p id="intro">An intro</p>
			<h2 id="power">Power</h2>
			<p id="step">Turn on\n\t\tteh <b>power</b>.</p>
			<h3 id="trap">Trap</h3>
			<p id="last">Build the trap</p>
		</div>
		<p id="after">After the guide</p>`
	document.body.append(page)
})

afterEach(() => {
	document.getSelection()?.removeAllRanges()
	page.remove()
})

const element = (id: string) => {
	const found = document.getElementById(id)

	if (found === null) throw new Error(`No #${id}`)

	return found
}

const select = (from: string, to = from, end = element(to).childNodes.length) =>
	document.getSelection()?.setBaseAndExtent(element(from), 0, element(to), end)

const press = (type: "pointerdown" | "pointerup") =>
	element("guide").dispatchEvent(new PointerEvent(type, { bubbles: true }))

/** Watches the guide, and keeps the reports in order. `pause` tells it that a dialog is open or closed. */
const watch = Effect.gen(function* () {
	const reports: Array<SelectedPassage | null> = []
	const paused = yield* Queue.unbounded<boolean>()

	yield* Mount.run(WatchSelection, {
		node: element("anchor"),
		args: { bodyId: "guide", isPaused: false },
		changes: Stream.map(Stream.fromQueue(paused), isPaused => ({ bodyId: "guide", isPaused })),
		send: report => Effect.sync(() => reports.push(report)),
	}).pipe(Effect.forkScoped)
	yield* Effect.sleep("50 millis")

	return {
		reports,
		pause: (isPaused: boolean) => Queue.offer(paused, isPaused),
	}
})

describe("the selected passage", () => {
	it.effect("is one line of text under its nearest heading", () =>
		Effect.gen(function* () {
			const { reports } = yield* watch
			select("step")
			yield* settled
			expect(reports.at(-1)).toMatchObject({ text: "Turn on teh power.", headingId: "power" })
			select("trap")
			yield* settled
			expect(reports.at(-1)).toMatchObject({ text: "Trap", headingId: "trap" })
			select("intro")
			yield* settled
			expect(reports.at(-1)).toMatchObject({ text: "An intro", headingId: null })
		}).pipe(TestClock.withLive),
	)

	it.effect("counts when it was selected before the page's code ran", () =>
		Effect.gen(function* () {
			select("step")
			const { reports } = yield* watch
			yield* settled
			expect(reports.at(-1)).toMatchObject({ headingId: "power" })
		}).pipe(TestClock.withLive),
	)

	it.effect("goes with the selection", () =>
		Effect.gen(function* () {
			const { reports } = yield* watch
			select("step")
			yield* settled
			expect(reports.at(-1)).toMatchObject({ headingId: "power" })
			document.getSelection()?.removeAllRanges()
			yield* settled
			expect(reports.at(-1)).toBeNull()
		}).pipe(TestClock.withLive),
	)

	it.effect("has all its text in the guide", () =>
		Effect.gen(function* () {
			const { reports } = yield* watch
			select("before", "step")
			yield* settled
			select("last", "after")
			yield* settled
			select("before", "after")
			yield* settled
			expect(Arr.filter(reports, Predicate.isNotNull)).toEqual([])

			// As a triple click selects the last paragraph.
			select("last", "after", 0)
			yield* settled
			expect(reports.at(-1)).toMatchObject({ text: "Build the trap", headingId: "trap" })
		}).pipe(TestClock.withLive),
	)

	it.effect("ends before the limit, between two characters", () =>
		Effect.gen(function* () {
			element("last").textContent = `${Str.repeat(PASSAGE_LIMIT - 2)("a")}🧟🧟`
			const { reports } = yield* watch
			select("last")
			yield* settled
			expect(reports.at(-1)).toMatchObject({ text: `${Str.repeat(PASSAGE_LIMIT - 2)("a")}…` })
		}).pipe(TestClock.withLive),
	)

	it.effect("waits until the pointer that selects it is up", () =>
		Effect.gen(function* () {
			const { reports } = yield* watch
			press("pointerdown")
			select("step")
			yield* settled
			expect(Arr.filter(reports, Predicate.isNotNull)).toEqual([])
			press("pointerup")
			yield* settled
			expect(reports.at(-1)).toMatchObject({ headingId: "power" })
		}).pipe(TestClock.withLive),
	)

	it.effect("stays while a dialog has the focus, and is selected again after", () =>
		Effect.gen(function* () {
			const { reports, pause } = yield* watch
			select("step")
			yield* settled
			expect(reports.at(-1)).toMatchObject({ headingId: "power" })
			yield* pause(true)
			yield* settled
			document.getSelection()?.removeAllRanges()
			yield* settled
			expect(reports.at(-1)).toMatchObject({ headingId: "power" })

			yield* pause(false)
			yield* Effect.sleep("50 millis")
			element("anchor").focus()
			yield* settled
			expect(document.getSelection()?.toString()).toContain("power")
		}).pipe(TestClock.withLive),
	)

	it.effect("is selected again however long the dialog takes to give the focus back", () =>
		Effect.gen(function* () {
			const { pause } = yield* watch
			select("step")
			yield* settled
			yield* pause(true)
			yield* settled
			document.getSelection()?.removeAllRanges()

			yield* pause(false)
			yield* Effect.sleep("1200 millis")
			// Focus clears the selection in WebKit.
			document.getSelection()?.removeAllRanges()
			element("anchor").focus()
			yield* settled
			expect(document.getSelection()?.toString()).toContain("power")
		}).pipe(TestClock.withLive),
	)

	it.effect("is selected again when the focus is back before the dialog is closed", () =>
		Effect.gen(function* () {
			const { pause } = yield* watch
			select("step")
			yield* settled
			yield* pause(true)
			yield* settled
			document.getSelection()?.removeAllRanges()
			element("anchor").focus()

			yield* pause(false)
			yield* settled
			expect(document.getSelection()?.toString()).toContain("power")
		}).pipe(TestClock.withLive),
	)
})
