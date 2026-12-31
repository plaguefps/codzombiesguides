import { Effect, Number as Num, Queue, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import { HtmlSubscription } from "effect/ui/html"
import { CLICKED_MAP, type ClickedPoint } from "@/map/clicked-location"
import { GestureCommand, GestureEvent, noGesture, stepGesture } from "@/map/gesture-state"
import {
	ALIGN_MS,
	ANIMATION_MS,
	EXACT,
	GLIDE_DECAY_PER_MS,
	MAP_ACTIONS,
	MAP_KEYS,
	MAX_FRAME_MS,
	MAX_STRETCH,
	REST,
	UNSEEN_PX,
	WHEEL_GLIDE_MS,
	WHEEL_REST,
	easeOut,
	liftForPopup,
	parseBoxAttribute,
} from "@/map/motion"
import { pixelGridFor } from "@/map/pixel-grid"
import { sharpenerFor } from "@/map/sharpen"
import { LayerTiles, tileSetOf } from "@/map/tiles"
import {
	Box,
	MapView,
	clampView,
	dragBy,
	fitBox,
	fitted,
	frameOf,
	interpolate,
	layerTranslate,
	locationAt,
	markerScaleAt,
	sameView,
	scaleOf,
	zoomAround,
	zoomToNextWholeLevel,
	type MapView as View,
	type OffsetFromCenter,
} from "@/map/view"
import { REDUCED_MOTION } from "@/utils/constants"
import { onNextFrame } from "@/utils/frames"
import { wheelDeltaZoom } from "@/utils/wheel-zoom"

/** The marker popup, which the page draws after the map. */
export const POPUP_ID = "map-marker-popup"

/** Where the map came to rest. */
export interface Settled {
	readonly view: View
	/** Fits the whole map on the screen, so it changes with the screen's size. */
	readonly minZoom: number
}

/**
 * A search result for the map to show. An area fits its box. A marker, at `at` in image
 * pixels, is centered at no less than the zoom that fits its area. `seq` tells one pick from the
 * next, so picking the same result twice shows it twice.
 */
export const Reveal = Schema.Struct({
	seq: Schema.Int,
	box: Box,
	at: Schema.NullOr(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
})

export type Reveal = typeof Reveal.Type

export const DriveMap = Mount.makeStream(
	"DriveMap",
	{
		args: {
			/** Null for the whole map fitted, the view the server draws. */
			view: Schema.NullOr(MapView),
			tiles: LayerTiles,
			/** The id of the marker whose popup is open. The map centers it when it opens. */
			openPlace: Schema.NullOr(Schema.String),
			/** The last search result picked, which the map moves to when it changes. */
			reveal: Schema.NullOr(Reveal),
			iconSize: Schema.Finite,
			/** Whether the controls, keys, area names and wheel animate to their view. */
			animateZoom: Schema.Boolean,
			/** Whether the map glides to a marker that opens or takes focus. */
			animateFlyTo: Schema.Boolean,
		},
	},
	(node: HTMLElement, initial, changes) =>
		Stream.callback<Settled>(
			Effect.fnUntraced(function* (queue) {
				const media = yield* HtmlSubscription.MediaQueries
				const frames = yield* HtmlSubscription.AnimationFrames
				const reducedMotion = () => media.matches(REDUCED_MOTION) === true
				const stage = node.querySelector<HTMLElement>(":scope > [data-slot=map-stage]")
				const markers = node.querySelector<HTMLElement>(":scope > [data-slot=map-markers]")
				const tiles = stage?.querySelector<HTMLElement>(":scope > [data-slot=map-tiles]") ?? null

				if (stage === null || markers === null || tiles === null)
					return yield* Effect.die(new Error("DriveMap needs the map's stage, tiles and markers"))

				const image = tileSetOf(initial.tiles)
				const maxZoom = image.maxLevel
				let viewport = { width: node.clientWidth, height: node.clientHeight }
				let frame = frameOf(image, viewport, maxZoom)
				let view = clampView(initial.view ?? fitted(frame), frame)
				// What the page last heard, from a settle or from its args. Null until it hears a zoom range.
				let reported: { readonly view: View; readonly minZoom: number } | null = null
				// Where the running animation ends, so a key pressed mid-animation steps from there.
				let goal: View | null = null
				// Stops the running animation or glide, null when nothing animates.
				let cancelFrames: (() => void) | null = null
				// Where the wheel is zooming to, and the point that stays put. Null when it isn't.
				let wheel: { readonly zoom: number; readonly anchor: OffsetFromCenter } | null = null
				let openPlace = initial.openPlace
				let { iconSize } = initial
				let animate = { zoom: initial.animateZoom, flyTo: initial.animateFlyTo }
				// True from the first step of a zoom until the map rests.
				let zooming = false
				// The scale the stage is laid out at.
				let laidOut = Number.NaN
				// What the markers were last put on whole pixels for.
				let restScale = Number.NaN
				let restStep = Number.NaN
				let gesture = noGesture
				const grid = pixelGridFor(markers, image)
				const sharpen = yield* sharpenerFor(tiles, initial.tiles)
				// One item per write. Debounced, it marks the map at rest.
				const moves = yield* Queue.sliding<void>(1)

				const resizes = new ResizeObserver(() => {
					// A map showing all of itself keeps doing so, as when a phone turns.
					const whole = view.zoom <= frame.minZoom + 1e-6
					viewport = { width: node.clientWidth, height: node.clientHeight }
					frame = frameOf(image, viewport, maxZoom)
					const next = whole ? fitted(frame) : clampView(view, frame)

					if (sameView(next, view)) sharpen(view, viewport, false)
					else place(next)

					if (cancelFrames === null && gesture.pointers.length === 0) settle()
				})

				// The size of a screen pixel, as precise as CSS keeps it. Any more, and a place halfway
				// between two pixels rounds one way here and the other in `map.css`.
				const pixel = () => Math.fround(1 / (node.ownerDocument.defaultView?.devicePixelRatio ?? 1))

				/** Moves the layers to the view. A pan moves them by whole screen pixels, a zoom freely. */
				const draw = () => {
					const scale = scaleOf(view.zoom)
					const step = zooming ? EXACT : pixel()
					const stretch = scale / laidOut
					const translate = layerTranslate(view, step, zooming ? grid.layer : { x: 0, y: 0 })

					if (!zooming || stretch > MAX_STRETCH || stretch < 1 / MAX_STRETCH) {
						laidOut = scale
						stage.style.setProperty("--map-scale", String(scale))
					}

					stage.style.transform = `${translate} scale(${scale / laidOut})`
					markers.style.transform = translate

					if (zooming) grid.draw(scale)
					else if (scale !== restScale || step !== restStep) {
						restScale = scale
						restStep = step
						// For `map.css`, which places the markers drawn from here on.
						markers.style.setProperty("--step", String(step))
						markers.style.setProperty("--map-scale", String(scale))
						markers.style.setProperty("--marker-scale", String(markerScaleAt(scale)))
						grid.rest(view, step)
						grid.draw(scale)
					}
				}

				/** Ends a zoom, before the page hears its view and draws other markers for it. */
				const land = () => {
					if (!zooming) return
					zooming = false
					// It can land on the scale it started from, with its markers still between pixels.
					restScale = Number.NaN
					draw()
				}

				const place = (next: View) => {
					const zoomed = next.zoom !== view.zoom
					view = next
					sharpen(view, viewport, zooming && zoomed)
					draw()

					// The open popup follows its marker by scroll events, and a moved map sends none.
					if (openPlace !== null) node.dispatchEvent(new Event("scroll"))
				}

				const move = (next: View) => {
					place(next)
					node.dataset.moving = ""
					Queue.offerUnsafe(moves, undefined)
				}

				/**
				 * Moves the map. `toward` is the view a zoom ends at and the share of the way left there
				 * that this frame covers. A gesture has no such view.
				 */
				const write = (next: View, toward?: { readonly view: View; readonly share: number }) => {
					// A wheel past the zoom limit or a drag against an edge changes nothing to redraw.
					// Exact, since an animation's last frames move less than `sameView` notices.
					if (
						next.centerX === view.centerX &&
						next.centerY === view.centerY &&
						next.zoom === view.zoom
					)
						return

					if (!zooming && next.zoom !== view.zoom) {
						grid.rest(view, pixel())
						zooming = true
					}

					if (zooming && toward !== undefined) grid.approach(toward.view, pixel(), toward.share)
					move(next)
				}

				place(view)

				// Tells the page the view, once per change. Safe to call after any gesture ends,
				// including one cut short.
				const settle = () => {
					if (zooming && !reducedMotion() && grid.approach(view, pixel(), 0) > UNSEEN_PX)
						return align()
					land()
					const { minZoom } = frame

					if (reported !== null && sameView(view, reported.view) && minZoom === reported.minZoom)
						return
					reported = { view, minZoom }
					Queue.offerUnsafe(queue, { view, minZoom })
				}

				// Gives the page the zoom range, and a view in numbers for the server's fitted one.
				settle()

				const focusPopup = () =>
					node.ownerDocument
						.getElementById(POPUP_ID)
						?.querySelector<HTMLElement>("button")
						?.focus({ preventScroll: true })

				// The popup hides while its marker is off screen, which a marker can be for a moment
				// as the map flies to it, and focus inside falls to the page. Once the map stops, it
				// goes back.
				let refocus = false

				const rest = () => {
					delete node.dataset.moving
					sharpen(view, viewport, false)

					if (gesture.pointers.length === 0 && cancelFrames === null) settle()
					const fell = node.ownerDocument.activeElement === node.ownerDocument.body

					if (refocus && fell) focusPopup()

					refocus = false
				}

				const stop = () => {
					cancelFrames?.()
					cancelFrames = null
					goal = null
					wheel = null
				}

				/** Runs `step` once a frame with the time since the last one, until it returns false. */
				const everyFrame = (step: (dt: number) => boolean) => {
					let last = frames.now()

					cancelFrames = frames.listen(now => {
						const dt = Num.clamp(now - last, { minimum: 0, maximum: MAX_FRAME_MS })
						last = now

						// A frame stamped before `now()` was read has nothing to step.
						if (dt === 0 || step(dt)) return
						stop()
						settle()
					})
				}

				/** Eases the markers onto whole pixels after a zoom that couldn't know where it would end. */
				const align = () => {
					stop()
					let left = ALIGN_MS

					everyFrame(dt => {
						const share = Math.min(1, dt / left)
						left -= dt
						grid.approach(view, pixel(), share)
						move(view)

						return share < 1
					})
				}

				const animateTo = (target: View, kind: "zoom" | "flyTo") => {
					stop()

					if (sameView(target, view) || reducedMotion() || !animate[kind]) {
						if (!sameView(target, view)) write(target, { view: target, share: 1 })
						settle()

						return
					}

					const from = view
					let elapsed = 0
					goal = target

					everyFrame(dt => {
						const before = easeOut(elapsed / ANIMATION_MS)
						elapsed = Math.min(ANIMATION_MS, elapsed + dt)
						const t = elapsed / ANIMATION_MS
						const now = easeOut(t)
						const share = (now - before) / (1 - before)
						write(interpolate(from, target, now), { view: target, share })

						return t < 1
					})
				}

				const glide = (vx: number, vy: number) =>
					everyFrame(dt => {
						const decay = GLIDE_DECAY_PER_MS ** dt
						vx *= decay
						vy *= decay
						const next = dragBy(view, { dx: vx * dt, dy: vy * dt }, frame)
						// At the edge of the image the view stops changing before the speed runs out.
						const moving = !sameView(next, view)
						write(next)

						return moving && Math.hypot(vx, vy) > 0.02
					})

				const offsetOf = (
					clientX: number,
					clientY: number,
					box = node.getBoundingClientRect(),
				): OffsetFromCenter => ({
					dx: clientX - (box.left + box.width / 2),
					dy: clientY - (box.top + box.height / 2),
				})

				// Where the map was at the last press. Measuring on each move would restyle the markers twice
				// a frame in a pinch.
				let touchedBox = node.getBoundingClientRect()

				const zoomIn = (clientX: number, clientY: number, direction: 1 | -1) =>
					animateTo(
						zoomToNextWholeLevel(goal ?? view, direction, offsetOf(clientX, clientY), frame),
						"zoom",
					)

				const isOnButton = (event: Event) =>
					event.target instanceof Element && event.target.closest("button") !== null

				const send = (event: GestureEvent) => {
					const [next, command] = stepGesture(gesture, event)
					gesture = next

					if (gesture.pointers.length === 0) delete node.dataset.dragging

					GestureCommand.$match(command, {
						None: () => {},
						Stop: () => {
							stop()
							touchedBox = node.getBoundingClientRect()
						},
						Drag: ({ id, dx, dy }) => {
							// Capture only once it's a drag, so a tap still clicks the marker under it.
							if (!node.hasPointerCapture(id)) {
								node.setPointerCapture(id)
								node.dataset.dragging = ""
							}

							write(dragBy(view, { dx, dy }, frame))
						},
						Pinch: ({ levels, from, to }) => {
							const anchor = offsetOf(from.x, from.y, touchedBox)
							const zoomed = zoomAround(view, view.zoom + levels, anchor, frame)

							write(dragBy(zoomed, { dx: to.x - from.x, dy: to.y - from.y }, frame))
						},
						DoubleTap: ({ x, y }) => zoomIn(x, y, 1),
						Fling: ({ vx, vy }) => (reducedMotion() ? settle() : glide(vx, vy)),
						Settle: settle,
						BlockClick: () => {},
					})

					return command
				}

				const pointerAt = ({ pointerId, clientX, clientY, timeStamp }: PointerEvent) => ({
					id: pointerId,
					x: clientX,
					y: clientY,
					t: timeStamp,
				})

				const onPointerDown = (event: PointerEvent) => {
					if (event.pointerType === "mouse" && event.button !== 0) return
					send(GestureEvent.Pressed({ ...pointerAt(event), type: event.pointerType }))
				}

				const onPointerMove = (event: PointerEvent) =>
					send(
						// A mouse released where the map can't see it, such as outside the window.
						event.pointerType === "mouse" && event.buttons === 0
							? GestureEvent.Canceled({ id: event.pointerId })
							: GestureEvent.Moved(pointerAt(event)),
					)

				const onPointerUp = (event: PointerEvent) =>
					send(GestureEvent.Lifted({ ...pointerAt(event), onButton: isOnButton(event) }))

				const onPointerCancel = ({ pointerId }: PointerEvent) =>
					send(GestureEvent.Canceled({ id: pointerId }))

				const swallowClickAfterDrag = (event: MouseEvent) => {
					// A click from Enter or Space has no pointer behind it.
					if (event.detail === 0) return

					if (!GestureCommand.$is("BlockClick")(send(GestureEvent.Clicked()))) return
					event.stopPropagation()
					event.preventDefault()
				}

				const onWheel = (event: WheelEvent) => {
					event.preventDefault()
					const from = wheel
					const anchor = offsetOf(event.clientX, event.clientY)
					const change = wheelDeltaZoom(event.deltaY, event.deltaMode, event.ctrlKey)

					// A pinch already moves in small steps, and must keep up with the fingers.
					if (event.ctrlKey || reducedMotion() || !animate.zoom) {
						stop()
						const next = zoomAround(view, view.zoom + change, anchor, frame)
						write(next, event.ctrlKey ? undefined : { view: next, share: 1 })

						return
					}

					const end = zoomAround(view, (from?.zoom ?? view.zoom) + change, anchor, frame)

					if (from === null) stop()
					goal = end
					wheel = { zoom: end.zoom, anchor }

					if (from === null)
						everyFrame(dt => {
							if (wheel === null) return false
							const left = wheel.zoom - view.zoom
							const isOver = Math.abs(left) < WHEEL_REST
							const share = isOver ? 1 : 1 - Math.exp(-dt / WHEEL_GLIDE_MS)

							write(zoomAround(view, view.zoom + left * share, wheel.anchor, frame), {
								view: goal ?? view,
								share,
							})

							return !isOver
						})
				}

				const onDoubleClick = (event: MouseEvent) => {
					// Some browsers also send one for a double tap, which has zoomed already.
					if (isOnButton(event) || gesture.touched) return
					zoomIn(event.clientX, event.clientY, event.shiftKey ? -1 : 1)
				}

				// A marker keeps the keys too. Closing its popup hands focus back to it.
				const onKeyDown = (event: KeyboardEvent) => {
					if (
						!(event.target instanceof Node) ||
						!node.contains(event.target) ||
						event.ctrlKey ||
						event.metaKey ||
						event.altKey
					)
						return
					const action = MAP_ACTIONS.get(MAP_KEYS.get(event.key) ?? "")

					if (action === undefined) return
					event.preventDefault()
					animateTo(action(goal ?? view, frame), "zoom")
				}

				const lifted = (target: View): View => liftForPopup(target, viewport.height, frame)

				// The marker's offset is measured on the view on screen. A zoom still running keeps
				// its target zoom.
				const centerOn = (element: Element, hasPopup: boolean) => {
					const rect = element.getBoundingClientRect()
					const { dx, dy } = offsetOf(rect.left + rect.width / 2, rect.top + rect.height / 2)

					const target = clampView(
						{ ...dragBy(view, { dx: -dx, dy: -dy }, frame), zoom: (goal ?? view).zoom },
						frame,
					)

					animateTo(hasPopup ? lifted(target) : target, "flyTo")
				}

				// Keeps a marker reached with the keyboard in view and on top of whatever covers the
				// map, such as the controls or the popup. A pressed one is in view already.
				const revealFocused = (event: FocusEvent) => {
					if (
						!(event.target instanceof Element) ||
						event.target === node ||
						!event.target.matches(":focus-visible")
					)
						return
					const box = node.getBoundingClientRect()
					const rect = event.target.getBoundingClientRect()

					const top = node.ownerDocument.elementFromPoint(
						rect.left + rect.width / 2,
						rect.top + rect.height / 2,
					)

					const shown =
						rect.left >= box.left &&
						rect.right <= box.right &&
						rect.top >= box.top &&
						rect.bottom <= box.bottom &&
						top !== null &&
						event.target.contains(top)

					if (!shown) centerOn(event.target, false)
				}

				const reveal = ({ box, at }: Reveal) => {
					const area = fitBox(box, viewport, frame)

					if (at === null) return animateTo(area, "zoom")
					const zoom = Math.max((goal ?? view).zoom, area.zoom)

					animateTo(lifted({ centerX: at.x, centerY: at.y, zoom }), "flyTo")
				}

				// The zoom and pan controls sit beside the map, outside this node.
				const onControl = (event: MouseEvent) => {
					const control =
						event.target instanceof Element ? event.target.closest("[data-map-action]") : null

					const name = control?.getAttribute("data-map-action") ?? ""

					if (control === null || control.getAttribute("aria-disabled") === "true") return

					// An area's name zooms to the box around its markers.
					if (name === "fit") {
						const box = parseBoxAttribute(control.getAttribute("data-map-box") ?? "")

						return animateTo(fitBox(box, viewport, frame), "zoom")
					}

					const action = MAP_ACTIONS.get(name)

					if (action !== undefined) animateTo(action(goal ?? view, frame), "zoom")
				}

				// Aborted when the mount's scope closes, which removes every listener.
				const signal = yield* Effect.abortSignal
				resizes.observe(node)
				node.addEventListener("pointerdown", onPointerDown, { signal })
				node.addEventListener("pointermove", onPointerMove, { signal })
				// A release can land outside the map, such as on a control.
				node.ownerDocument.addEventListener("pointerup", onPointerUp, { signal })
				node.ownerDocument.addEventListener("pointercancel", onPointerCancel, { signal })
				node.addEventListener("click", swallowClickAfterDrag, { capture: true, signal })
				node.addEventListener("wheel", onWheel, { passive: false, signal })
				node.addEventListener("dblclick", onDoubleClick, { signal })
				node.addEventListener("keydown", onKeyDown, { signal })
				node.addEventListener("focusin", revealFocused, { signal })

				;(node.parentElement ?? node).addEventListener("click", onControl, { signal })

				// For placing new markers: `ClickedLocation` shows where a click landed. A marker's popup
				// says where the marker is itself.
				if (import.meta.env.DEV)
					node.addEventListener(
						"click",
						({ clientX, clientY, target }) => {
							if (target instanceof Element && target.closest("[data-slot=map-marker]") !== null)
								return

							const detail = locationAt(view, offsetOf(clientX, clientY), frame)

							// Beside the picture, where no marker can be.
							if (Math.min(detail.x, detail.y) < 0 || Math.max(detail.x, detail.y) > 1) return

							node.dispatchEvent(
								new CustomEvent<ClickedPoint>(CLICKED_MAP, { bubbles: true, detail }),
							)
						},
						{ signal },
					)

				yield* Effect.addFinalizer(() =>
					Effect.sync(() => {
						stop()
						resizes.disconnect()
					}),
				)

				yield* Stream.fromQueue(moves).pipe(
					Stream.debounce(REST),
					Stream.runForEach(() => Effect.sync(rest)),
					Effect.forkScoped,
				)

				// The page passes back the views this map settles, so only a picked search result and
				// an opened popup are news.
				let revealed = initial.reveal?.seq ?? null

				yield* Stream.runForEach(changes, args =>
					Effect.sync(() => {
						animate = { zoom: args.animateZoom, flyTo: args.animateFlyTo }

						if (args.iconSize !== iconSize) {
							iconSize = args.iconSize

							// A zoom measures them again when it ends.
							if (!zooming) grid.release()
						}

						const picked = args.reveal !== null && args.reveal.seq !== revealed

						if (args.reveal !== null && picked) {
							revealed = args.reveal.seq
							reveal(args.reveal)
						}

						if (args.openPlace === openPlace) return
						const switched = openPlace !== null && args.openPlace !== null
						openPlace = args.openPlace
						const marker = openPlace === null ? null : node.ownerDocument.getElementById(openPlace)

						// A picked marker is already on its way.
						if (marker !== null && !picked) centerOn(marker, true)

						// The popup takes focus when it opens, but not when it switches markers. Moving it
						// there too lets a screen reader read the new marker.
						refocus = openPlace !== null

						if (switched) onNextFrame(frames, focusPopup)
					}),
				).pipe(Effect.forkScoped)
			}),
		),
)
