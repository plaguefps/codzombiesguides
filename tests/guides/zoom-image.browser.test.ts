import { it } from "@effect/vitest"
import { Array as Arr, Effect, Layer, Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { BrowserCase, TestAnimationFrames, TestMediaQueries } from "effect/ui/html/testing"
import { Case } from "effect/ui/testing"
import { describe, expect } from "vite-plus/test"
import { ZoomImage } from "@/guides/zoom-image"
import { REDUCED_MOTION } from "@/utils/constants"

const Message = UiSchema.TaggedEnum({ PressedImage: {}, PressedHide: {} })

/** A viewer that counts the clicks on its image, and can move on to another one. */
const Viewer = Html.component({
	name: "Viewer",
	model: Schema.Struct({ clicks: Schema.Finite, isShown: Schema.Boolean }),
	message: Message,
}).make({
	init: () => ({ clicks: 0, isShown: true }),
	update: {
		PressedImage: $ => $.evolve({ clicks: $.model.clicks + 1 }),
		PressedHide: $ => $.evolve({ isShown: false }),
	},
	view: (h, { clicks, isShown }) =>
		h.div.attrs({ role: "dialog", style: "position:fixed;left:0;top:0" }).children(
			h.div
				.attrs({ style: "width:800px;height:400px;overflow:hidden", "data-frame": "" })
				.on("click", Message.PressedImage())
				.onMount(ZoomImage({ isShown }))
				.children(h.img.attrs({ alt: "", style: "display:block;width:100%;height:100%" })),
			h.button.on("click", Message.PressedHide()).children("Next"),
			h.output.children(String(clicks)),
		),
})

const must = (element: Element | null): HTMLElement => {
	if (!(element instanceof HTMLElement)) throw new Error("The viewer is missing an element")

	return element
}

const openViewer = Effect.gen(function* () {
	const frames = TestAnimationFrames.make()
	const media = TestMediaQueries.make()

	const FakedViewer = Viewer.pipe(
		Component.provide(
			Layer.mergeAll(
				Layer.succeed(HtmlSubscription.AnimationFrames, frames),
				Layer.succeed(HtmlSubscription.MediaQueries, media),
			),
		),
	)

	const container = document.createElement("div")
	document.body.append(container)
	yield* BrowserCase.mount(Case.make(FakedViewer, { open: { props: {} } }).open, container)

	const frame = must(container.querySelector("[data-frame]"))
	const image = must(frame.querySelector("img"))
	const button = must(container.querySelector("button"))
	const clicks = must(container.querySelector("output"))
	const captured = new Set<number>()

	// The browser refuses to capture a pointer that isn't really down.
	frame.setPointerCapture = id => void captured.add(id)
	frame.hasPointerCapture = id => captured.has(id)

	const fire = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
		image.dispatchEvent(
			new PointerEvent(type, {
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				pointerId: 1,
				pointerType: "mouse",
				buttons: 1,
				...init,
			}),
		)

	return {
		button,
		media,
		clicks: () => Number(clicks.textContent),
		isZoomed: () => frame.hasAttribute("data-zoomed"),
		view: () => {
			const { a: scale, e: x, f: y } = new DOMMatrix(image.style.transform)

			return { scale, x, y }
		},
		/** Runs frames for long enough that any glide is over. */
		settle: () => {
			for (const _ of Arr.range(1, 40)) frames.fire(16)
		},
		/** Whether the page still handles the event itself, as by scrolling or zooming. */
		wheel: (init: WheelEventInit, on: HTMLElement = image) =>
			on.dispatchEvent(
				new WheelEvent("wheel", {
					bubbles: true,
					cancelable: true,
					clientX: 400,
					clientY: 200,
					...init,
				}),
			),
		press: (key: string, init: KeyboardEventInit = {}) =>
			button.dispatchEvent(
				new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
			),
		pressDown: (x: number) => fire("pointerdown", x, 200),
		click: (x: number, y: number, pointerType = "mouse") => {
			fire("pointerdown", x, y, { pointerType })
			fire("pointerup", x, y, { buttons: 0, pointerType })
			fire("click", x, y, { detail: 1 })
		},
		drag: (from: number, to: number, pointerType = "mouse") => {
			fire("pointerdown", from, 200, { pointerType })
			fire("pointermove", to, 200, { pointerType })
			fire("pointerup", to, 200, { buttons: 0, pointerType })
			fire("click", to, 200, { detail: 1 })
		},
	}
})

describe("the wheel", () => {
	it.effect("glides in on the point under the pointer, and back out to the fitted size", () =>
		Effect.gen(function* () {
			const { wheel, settle, view } = yield* openViewer

			expect(wheel({ deltaY: -500, clientX: 600, clientY: 300 })).toBe(false)
			expect(view().scale).toBe(1)
			settle()
			expect(view().scale).toBeCloseTo(2)
			expect(view().x).toBeCloseTo(-200)
			expect(view().y).toBeCloseTo(-100)

			wheel({ deltaY: 5000 })
			settle()
			expect(view()).toEqual({ scale: 1, x: 0, y: 0 })
		}),
	)

	it.effect("adds up turns made during the glide", () =>
		Effect.gen(function* () {
			const { wheel, settle, view } = yield* openViewer

			wheel({ deltaY: -250 })
			wheel({ deltaY: -250 })
			settle()
			expect(view().scale).toBeCloseTo(2)
		}),
	)

	it.effect("follows a trackpad pinch at once, and keeps the page from zooming", () =>
		Effect.gen(function* () {
			const { wheel, view } = yield* openViewer

			expect(wheel({ deltaY: -100, ctrlKey: true })).toBe(false)
			expect(view().scale).toBeCloseTo(2)
		}),
	)

	it.effect("zooms at once for readers who want less motion", () =>
		Effect.gen(function* () {
			const { wheel, view, media } = yield* openViewer

			media.set(REDUCED_MOTION, true)
			wheel({ deltaY: -500 })
			expect(view().scale).toBeCloseTo(2)
		}),
	)

	it.effect("works over a button that covers the image, but not beside the image", () =>
		Effect.gen(function* () {
			const { wheel, settle, view, button } = yield* openViewer

			expect(wheel({ deltaY: -500, clientY: 410 }, button)).toBe(true)
			settle()
			expect(view().scale).toBe(1)

			wheel({ deltaY: -500 }, button)
			settle()
			expect(view().scale).toBeCloseTo(2)
		}),
	)
})

describe("a click", () => {
	for (const pointer of ["mouse", "touch"]) {
		it.effect(
			`with a ${pointer} zooms in on the point under it, and the next one fits it again`,
			() =>
				Effect.gen(function* () {
					const { click, settle, view } = yield* openViewer

					click(600, 300, pointer)
					settle()
					expect(view().scale).toBeCloseTo(2.5)
					expect(view().x).toBeCloseTo(-300)
					expect(view().y).toBeCloseTo(-150)

					click(100, 100, pointer)
					settle()
					expect(view()).toEqual({ scale: 1, x: 0, y: 0 })
				}),
		)
	}

	it.effect("beside the image doesn't zoom it", () =>
		Effect.gen(function* () {
			const { button, settle, view } = yield* openViewer

			button.click()
			settle()
			expect(view().scale).toBe(1)
		}),
	)
})

describe("the keys", () => {
	it.effect("zoom in, out and back to the fitted size", () =>
		Effect.gen(function* () {
			const { press, settle, view } = yield* openViewer

			press("+")
			press("=")
			settle()
			expect(view().scale).toBeCloseTo(2.25)
			press("-")
			settle()
			expect(view().scale).toBeCloseTo(1.5)
			press("0")
			settle()
			expect(view()).toEqual({ scale: 1, x: 0, y: 0 })
		}),
	)

	it.effect("leave the browser its own zoom, and other keys alone", () =>
		Effect.gen(function* () {
			const { press, settle, view } = yield* openViewer

			expect(press("+", { ctrlKey: true })).toBe(true)
			expect(press("Escape")).toBe(true)
			expect(press("ArrowRight")).toBe(true)
			settle()
			expect(view().scale).toBe(1)
		}),
	)
})

describe("a drag", () => {
	it.effect("moves a zoomed image without clicking it", () =>
		Effect.gen(function* () {
			const { wheel, drag, view, clicks } = yield* openViewer

			wheel({ deltaY: -100, ctrlKey: true })
			drag(400, 450)
			yield* Effect.yieldNow
			expect(view().x).toBeCloseTo(50)
			expect(clicks()).toBe(0)

			drag(400, 402)
			yield* Effect.yieldNow
			expect(view().x).toBeCloseTo(50)
			expect(clicks()).toBe(1)
		}),
	)

	it.effect("lets an image on its way back to the fitted size finish", () =>
		Effect.gen(function* () {
			const { wheel, drag, settle, view } = yield* openViewer

			wheel({ deltaY: -100, ctrlKey: true })
			wheel({ deltaY: 5000 })
			drag(400, 450)
			expect(view().x).toBe(0)
			settle()
			expect(view().scale).toBe(1)
		}),
	)

	it.effect("leaves the image fitted when a press stops a zoom before it starts", () =>
		Effect.gen(function* () {
			const { wheel, pressDown, view, isZoomed } = yield* openViewer

			wheel({ deltaY: -500 })
			expect(isZoomed()).toBe(true)
			pressDown(400)
			expect(view().scale).toBe(1)
			expect(isZoomed()).toBe(false)
		}),
	)

	it.effect("doesn't move or click a fitted image", () =>
		Effect.gen(function* () {
			const { drag, view, clicks } = yield* openViewer

			drag(400, 450)
			yield* Effect.yieldNow
			expect(view()).toEqual({ scale: 1, x: 0, y: 0 })
			expect(clicks()).toBe(0)
		}),
	)

	it.effect("leaves a tap that slips on a fitted image a click", () =>
		Effect.gen(function* () {
			const { drag, clicks } = yield* openViewer

			drag(400, 412, "touch")
			yield* Effect.yieldNow
			expect(clicks()).toBe(1)
		}),
	)
})

it.effect("fits the image again once the viewer moves on, and leaves it so", () =>
	Effect.gen(function* () {
		const { wheel, button, settle, view, press } = yield* openViewer

		wheel({ deltaY: -100, ctrlKey: true })
		button.click()
		yield* Effect.promise(() =>
			expect
				.poll(() => {
					settle()

					return view().scale
				})
				.toBe(1),
		)

		press("+")
		settle()
		expect(view().scale).toBe(1)
	}),
)
