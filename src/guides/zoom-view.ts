import { Number as Num } from "effect"

export interface Size {
	readonly width: number
	readonly height: number
}

export interface Offset {
	readonly x: number
	readonly y: number
}

/** A picture in its frame. `x` and `y` are how far its middle is from the frame's, in pixels. */
export interface ZoomView extends Offset {
	/** 1 when the picture fits its frame. */
	readonly scale: number
}

/** The frame and the picture at scale 1, which can be smaller than the frame in one direction. */
export interface Layout {
	readonly frame: Size
	readonly picture: Size
}

/** As far as phones let a page be pinched. */
export const MAX_SCALE = 5

export const fitted: ZoomView = { scale: 1, x: 0, y: 0 }

export const clampScale = (scale: number) =>
	Num.clamp(scale, { minimum: fitted.scale, maximum: MAX_SCALE })

const clampSide = (offset: number, picture: number, frame: number) => {
	const room = Math.max(0, (picture - frame) / 2)

	return Num.clamp(offset, { minimum: -room, maximum: room })
}

/** Keeps the picture's edges out of the frame, or centers it where it is smaller than the frame. */
export const clampView = ({ scale, x, y }: ZoomView, { frame, picture }: Layout): ZoomView => {
	const clamped = clampScale(scale)

	return {
		scale: clamped,
		x: clampSide(x, picture.width * clamped, frame.width),
		y: clampSide(y, picture.height * clamped, frame.height),
	}
}

export const panBy = (view: ZoomView, by: Offset, layout: Layout) =>
	clampView({ scale: view.scale, x: view.x + by.x, y: view.y + by.y }, layout)

/** Zooms with the point of the picture at `anchor`, measured from the frame's middle, staying put. */
export const zoomAround = (view: ZoomView, scale: number, anchor: Offset, layout: Layout) => {
	const next = clampScale(scale)
	const ratio = next / view.scale

	return clampView(
		{
			scale: next,
			x: anchor.x - (anchor.x - view.x) * ratio,
			y: anchor.y - (anchor.y - view.y) * ratio,
		},
		layout,
	)
}

/** The size of a picture shown whole in a frame, as `object-fit: contain` draws it. */
export const containedIn = (frame: Size, natural: Size): Size => {
	if (natural.width === 0 || natural.height === 0) return frame
	const scale = Math.min(frame.width / natural.width, frame.height / natural.height)

	return { width: natural.width * scale, height: natural.height * scale }
}
