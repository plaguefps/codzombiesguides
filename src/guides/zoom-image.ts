import { Effect, Number as Num, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import { HtmlSubscription } from "effect/ui/html"
import {
	stepZoomGesture,
	ZoomGesture,
	ZoomGestureCommand,
	ZoomGestureEvent,
} from "@/guides/zoom-gesture"
import {
	clampScale,
	clampView,
	containedIn,
	fitted,
	type Layout,
	type Offset,
	panBy,
	zoomAround,
	type ZoomView,
} from "@/guides/zoom-view"
import { REDUCED_MOTION } from "@/utils/constants"
import { wheelDeltaZoom } from "@/utils/wheel-zoom"

const ZOOMED = "data-zoomed"

const DRAGGING = "data-dragging"

/** Whether an event landed on a picture zoomed past its fitted size. */
export const isZoomed = (target: EventTarget | null) =>
	target instanceof Element && target.closest(`[${ZOOMED}]`) !== null

/** The zoom covers about two thirds of the way left in this time. */
const GLIDE_MS = 60

/** How close, as a share of the scale, the zoom ends its glide. */
const GLIDE_REST = 1e-3

/** Caps a frame's step, so a frame after a stall doesn't jump. */
const MAX_FRAME_MS = 50

const MOUSE_SLOP_PX = 4

const TOUCH_SLOP_PX = 10

const MIDDLE: Offset = { x: 0, y: 0 }

const KEY_STEP = 1.5

/** How far a click zooms a fitted picture: enough to read a small detail, and still know where it is. */
const CLICK_SCALE = 2.5

/** The scale each key zooms to from the one the picture is at or gliding to. */
const KEYS = new Map<string, (scale: number) => number>([
	["+", scale => scale * KEY_STEP],
	["=", scale => scale * KEY_STEP],
	["-", scale => scale / KEY_STEP],
	["0", () => fitted.scale],
])

/**
 * Lets the reader zoom the image in a frame by click, wheel, trackpad pinch or keys, and drag it once
 * zoomed. A click zooms in on the point under it, and one on a zoomed image fits it again. The wheel and the keys work anywhere in the dialog around it, as its buttons can lie over
 * the image and hold the focus. An image that isn't shown goes back to its fitted size. The frame has
 * `data-zoomed` while the image is larger, and `data-dragging` while it is dragged.
 */
export const ZoomImage = Mount.make(
	"ZoomImage",
	{ args: { isShown: Schema.Boolean } },
	(frame: HTMLElement, initial, changes) =>
		Effect.gen(function* () {
			const media = yield* HtmlSubscription.MediaQueries
			const frames = yield* HtmlSubscription.AnimationFrames
			const signal = yield* Effect.abortSignal
			const image = frame.querySelector("img")
			const dialog = frame.closest<HTMLElement>("[role=dialog]")

			if (image === null || dialog === null)
				return yield* Effect.die(new Error("ZoomImage needs an image, inside a dialog"))

			let { isShown } = initial
			let view = fitted
			let gesture: ZoomGesture = ZoomGesture.Idle()
			// Where the zoom is gliding to, and the point that stays put. Null when it rests.
			let goal: { readonly scale: number; readonly anchor: Offset } | null = null
			let stopFrames = () => {}

			const layout = (): Layout => {
				const box = { width: frame.clientWidth, height: frame.clientHeight }

				return {
					frame: box,
					picture:
						getComputedStyle(image).objectFit === "contain"
							? containedIn(box, { width: image.naturalWidth, height: image.naturalHeight })
							: box,
				}
			}

			const show = (next: ZoomView) => {
				view = next
				// Where a zoom is heading, so a press late in a zoom back out acts on a fitted image.
				frame.toggleAttribute(ZOOMED, (goal ?? view).scale > fitted.scale)
				image.style.transform =
					view.scale > fitted.scale
						? `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
						: ""
			}

			const stop = () => {
				stopFrames()
				goal = null
			}

			const jumpTo = (scale: number, anchor: Offset) => {
				stop()
				show(zoomAround(view, scale, anchor, layout()))
			}

			const glideTo = (scale: number, anchor: Offset) => {
				if (media.matches(REDUCED_MOTION) === true) return jumpTo(scale, anchor)
				const isGliding = goal !== null
				goal = { scale: clampScale(scale), anchor }
				show(view)

				if (isGliding) return
				let last = frames.now()

				stopFrames = frames.listen(now => {
					if (goal === null) return
					const dt = Num.clamp(now - last, { minimum: 0, maximum: MAX_FRAME_MS })
					last = now
					const left = Math.log(goal.scale / view.scale)

					if (Math.abs(left) < GLIDE_REST) return jumpTo(goal.scale, goal.anchor)
					const step = Math.exp(left * (1 - Math.exp(-dt / GLIDE_MS)))
					show(zoomAround(view, view.scale * step, goal.anchor, layout()))
				})
			}

			/** A point of the screen, measured from the frame's middle. */
			const anchorAt = ({ clientX, clientY }: MouseEvent): Offset => {
				const { left, top, width, height } = frame.getBoundingClientRect()

				return { x: clientX - left - width / 2, y: clientY - top - height / 2 }
			}

			const onWheel = (event: WheelEvent) => {
				const { left, top, right, bottom } = frame.getBoundingClientRect()
				const { clientX, clientY, deltaY, deltaMode, ctrlKey } = event

				const isOver =
					Num.between(clientX, { minimum: left, maximum: right }) &&
					Num.between(clientY, { minimum: top, maximum: bottom })

				if (!isShown || !isOver || deltaY === 0) return
				event.preventDefault()
				const ratio = 2 ** wheelDeltaZoom(deltaY, deltaMode, ctrlKey)
				const anchor = anchorAt(event)

				// A pinch already moves in small steps, and must keep up with the fingers.
				if (ctrlKey) jumpTo(view.scale * ratio, anchor)
				else glideTo((goal ?? view).scale * ratio, anchor)
			}

			const onKeyDown = (event: KeyboardEvent) => {
				const zoom = KEYS.get(event.key)

				if (!isShown || zoom === undefined || event.ctrlKey || event.metaKey || event.altKey) return
				event.preventDefault()
				glideTo(zoom((goal ?? view).scale), MIDDLE)
			}

			const send = (event: ZoomGestureEvent) => {
				const [next, command] = stepZoomGesture(gesture, event)
				gesture = next
				frame.toggleAttribute(DRAGGING, isZoomed(frame) && ZoomGesture.$is("Dragging")(gesture))

				return command
			}

			const onPointerDown = (event: PointerEvent) => {
				const { pointerId, pointerType, button, clientX, clientY, target } = event

				const isOnImage = target instanceof Node && frame.contains(target)
				const isMouse = pointerType === "mouse"
				const zoomed = isZoomed(frame)

				// A mouse also drags a fitted slide, which ends in a click. A finger's swipe doesn't.
				if (button !== 0 || !isOnImage || !(isMouse || zoomed))
					return send(ZoomGestureEvent.PressedElsewhere())

				if (zoomed) {
					stop()
					show(view)
				}

				return send(
					ZoomGestureEvent.Pressed({
						id: pointerId,
						x: clientX,
						y: clientY,
						slop: isMouse ? MOUSE_SLOP_PX : TOUCH_SLOP_PX,
					}),
				)
			}

			const onPointerMove = ({ pointerId, buttons, clientX, clientY }: PointerEvent) => {
				const command = send(
					// Released where the page can't see it, such as outside the window.
					buttons === 0
						? ZoomGestureEvent.Canceled({ id: pointerId })
						: ZoomGestureEvent.Moved({ id: pointerId, x: clientX, y: clientY }),
				)

				if (!ZoomGestureCommand.$is("Pan")(command) || !isZoomed(frame)) return

				// Only once it's a drag, so a plain press still clicks what is under it.
				if (!frame.hasPointerCapture(pointerId)) frame.setPointerCapture(pointerId)
				show(panBy(view, command.by, layout()))
			}

			// Before the viewer hears it, as the click of a drag that ends off the image would close it.
			const onClick = (event: MouseEvent) => {
				// A click from Enter or Space has no pointer behind it.
				const hasPointer = event.detail !== 0

				if (hasPointer && ZoomGestureCommand.$is("BlockClick")(send(ZoomGestureEvent.Clicked()))) {
					event.stopPropagation()
					event.preventDefault()

					return
				}

				// The keys click the button around the frame, if it has one.
				const target = hasPointer ? frame : (frame.closest("button") ?? frame)

				if (!isShown || !(event.target instanceof Node) || !target.contains(event.target)) return
				glideTo(isZoomed(frame) ? fitted.scale : CLICK_SCALE, hasPointer ? anchorAt(event) : MIDDLE)
			}

			const page = frame.ownerDocument
			const resizes = new ResizeObserver(() => show(clampView(view, layout())))
			resizes.observe(frame)

			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					stop()
					resizes.disconnect()
				}),
			)

			dialog.addEventListener("wheel", onWheel, { passive: false, signal })
			dialog.addEventListener("keydown", onKeyDown, { signal })
			// The browser's own drag of an image would end this one.
			frame.addEventListener(
				"dragstart",
				event => {
					if (isZoomed(frame)) event.preventDefault()
				},
				{ signal },
			)
			// A drag can end off the image, and its click then lands there too.
			page.addEventListener("pointerdown", onPointerDown, { capture: true, signal })
			page.addEventListener("pointermove", onPointerMove, { signal })
			page.addEventListener(
				"pointerup",
				({ pointerId }) => send(ZoomGestureEvent.Lifted({ id: pointerId })),
				{ signal },
			)
			page.addEventListener(
				"pointercancel",
				({ pointerId }) => send(ZoomGestureEvent.Canceled({ id: pointerId })),
				{ signal },
			)
			page.addEventListener("click", onClick, { capture: true, signal })

			return yield* Stream.runForEach(changes, next =>
				Effect.sync(() => {
					isShown = next.isShown

					if (!isShown) glideTo(fitted.scale, MIDDLE)
				}),
			).pipe(Effect.andThen(Effect.never))
		}),
)
