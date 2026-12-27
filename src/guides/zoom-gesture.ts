import type { Offset } from "@/guides/zoom-view"
import { Data, Match } from "effect"

interface Pointer extends Offset {
	readonly id: number
}

/** What the pointer is doing to a picture. */
export type ZoomGesture = Data.TaggedEnum<{
	Idle: {}
	/** Down, but not far enough from where it went down to be a drag. */
	Pressed: Pointer & { readonly slop: number }
	Dragging: Pointer
	/** A drag has just ended, and the click the browser sends for it is still to come. */
	Dragged: {}
}>

export const ZoomGesture = Data.taggedEnum<ZoomGesture>()

export type ZoomGestureEvent = Data.TaggedEnum<{
	/** `slop` is how many pixels the pointer may go before it drags. */
	Pressed: Pointer & { readonly slop: number }
	/** Pressed where there is nothing to drag. */
	PressedElsewhere: {}
	Moved: Pointer
	Lifted: { readonly id: number }
	Canceled: { readonly id: number }
	Clicked: {}
}>

export const ZoomGestureEvent = Data.taggedEnum<ZoomGestureEvent>()

export type ZoomGestureCommand = Data.TaggedEnum<{
	None: {}
	Pan: { readonly by: Offset }
	BlockClick: {}
}>

export const ZoomGestureCommand = Data.taggedEnum<ZoomGestureCommand>()

type Step = readonly [gesture: ZoomGesture, command: ZoomGestureCommand]

const { Idle, Pressed, Dragging, Dragged } = ZoomGesture

const { None, Pan, BlockClick } = ZoomGestureCommand

const move = (gesture: ZoomGesture, { id, x, y }: Pointer): Step => {
	const stay: Step = [gesture, None()]

	const dragFrom = (from: Pointer): Step => [
		Dragging({ id, x, y }),
		Pan({ by: { x: x - from.x, y: y - from.y } }),
	]

	return ZoomGesture.$match(gesture, {
		Idle: () => stay,
		Pressed: from =>
			from.id === id && Math.hypot(x - from.x, y - from.y) > from.slop ? dragFrom(from) : stay,
		Dragging: from => (from.id === id ? dragFrom(from) : stay),
		Dragged: () => stay,
	})
}

const release = (gesture: ZoomGesture, id: number, dragEndsIn: ZoomGesture): ZoomGesture =>
	ZoomGesture.$match(gesture, {
		Idle: () => gesture,
		Pressed: down => (down.id === id ? Idle() : gesture),
		Dragging: down => (down.id === id ? dragEndsIn : gesture),
		Dragged: () => gesture,
	})

export const stepZoomGesture = (gesture: ZoomGesture, event: ZoomGestureEvent): Step =>
	Match.value(event).pipe(
		Match.withReturnType<Step>(),
		Match.tagsExhaustive({
			// A second finger doesn't take over a drag.
			Pressed: ({ id, x, y, slop }) =>
				ZoomGesture.$is("Dragging")(gesture)
					? [gesture, None()]
					: [Pressed({ id, x, y, slop }), None()],
			PressedElsewhere: () => [ZoomGesture.$is("Dragged")(gesture) ? Idle() : gesture, None()],
			Moved: pointer => move(gesture, pointer),
			Lifted: ({ id }) => [release(gesture, id, Dragged()), None()],
			// The browser sends no click after a cancel.
			Canceled: ({ id }) => [release(gesture, id, Idle()), None()],
			Clicked: () =>
				ZoomGesture.$is("Dragged")(gesture) ? [Idle(), BlockClick()] : [gesture, None()],
		}),
	)
