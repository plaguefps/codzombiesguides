import { Array as Arr, Number as Num, Order, Schema } from "effect"

export const MapView = Schema.Struct({
	centerX: Schema.Finite,
	centerY: Schema.Finite,
	zoom: Schema.Finite,
})

export type MapView = typeof MapView.Type

export interface ImageSize {
	readonly width: number
	readonly height: number
}

/** A box on the image, in image pixels. */
export const Box = Schema.Struct({
	minX: Schema.Finite,
	minY: Schema.Finite,
	maxX: Schema.Finite,
	maxY: Schema.Finite,
})

export type Box = typeof Box.Type

/** The box around points that go from 0 at the image's top left to 1 at its bottom right. */
export const boundsOf = (
	points: Arr.NonEmptyReadonlyArray<{ readonly x: number; readonly y: number }>,
	image: ImageSize,
): Box => {
	const xs = Arr.map(points, ({ x }) => x * image.width)
	const ys = Arr.map(points, ({ y }) => y * image.height)

	return {
		minX: Arr.min(xs, Order.Number),
		minY: Arr.min(ys, Order.Number),
		maxX: Arr.max(xs, Order.Number),
		maxY: Arr.max(ys, Order.Number),
	}
}

export interface OffsetFromCenter {
	readonly dx: number
	readonly dy: number
}

/**
 * An image with the zooms it can show. `minZoom` fits the whole image on screen. `maxZoom`
 * shows one pixel of its sharpest tiles per screen pixel. Past that the map only blurs.
 */
export interface Frame extends ImageSize {
	readonly minZoom: number
	readonly maxZoom: number
}

/** The zoom that fits the whole image in the viewport. */
export const fitZoom = (viewport: ImageSize, image: ImageSize): number =>
	Math.log2(Math.min(viewport.width / image.width, viewport.height / image.height))

export const frameOf = (image: ImageSize, viewport: ImageSize, maxZoom: number): Frame => ({
	width: image.width,
	height: image.height,
	// A screen bigger than the sharpest image shows it whole at its sharpest.
	minZoom: Math.min(fitZoom(viewport, image), maxZoom),
	maxZoom,
})

/**
 * The scale that fits the whole image in the viewport, in CSS alone, so the server can draw
 * it without knowing the screen. `tan(atan2(a, b))` divides one length by another.
 */
export const fitScaleCss = (image: ImageSize, maxZoom: number): string =>
	`min(tan(atan2(100cqw, ${image.width}px)), tan(atan2(100cqh, ${image.height}px)), ${scaleOf(maxZoom)})`

/** How far one press of an arrow key or a pan button moves the map, in screen pixels. */
export const PAN_STEP_PX = 80

const WHOLE_ZOOM_TOLERANCE = 1e-6

export const scaleOf = (zoom: number): number => 2 ** zoom

/** Icons shrink to this share of their size while the map is small, so they cover less of it. */
const MIN_MARKER_SCALE = 0.625

/** The scale from which icons have their full size. */
const FULL_MARKER_AT = 1.75

/** The share of its size an icon has at a scale of the map. */
export const markerScaleAt = (scale: number): number =>
	Num.clamp(scale / FULL_MARKER_AT, { minimum: MIN_MARKER_SCALE, maximum: 1 })

const clampZoom = (zoom: number, frame: Frame) =>
	Num.clamp(zoom, { minimum: frame.minZoom, maximum: frame.maxZoom })

export const clampView = (view: MapView, frame: Frame): MapView => ({
	centerX: Num.clamp(view.centerX, { minimum: 0, maximum: frame.width }),
	centerY: Num.clamp(view.centerY, { minimum: 0, maximum: frame.height }),
	zoom: clampZoom(view.zoom, frame),
})

export const centered = (image: ImageSize, zoom: number): MapView => ({
	centerX: image.width / 2,
	centerY: image.height / 2,
	zoom,
})

/** The whole image, as large as fits. Where the map starts, and what reset goes back to. */
export const fitted = (frame: Frame): MapView => centered(frame, frame.minZoom)

export const dragBy = (view: MapView, { dx, dy }: OffsetFromCenter, frame: Frame): MapView => {
	const scale = scaleOf(view.zoom)

	return clampView(
		{ ...view, centerX: view.centerX - dx / scale, centerY: view.centerY - dy / scale },
		frame,
	)
}

/** The point of the image at an offset from the middle of the screen, from 0 to 1, as marker locations are. */
export const locationAt = (view: MapView, { dx, dy }: OffsetFromCenter, image: ImageSize) => {
	const scale = scaleOf(view.zoom)

	return {
		x: (view.centerX + dx / scale) / image.width,
		y: (view.centerY + dy / scale) / image.height,
	}
}

export const zoomAround = (
	view: MapView,
	zoom: number,
	anchor: OffsetFromCenter,
	frame: Frame,
): MapView => {
	const next = clampZoom(zoom, frame)
	const before = scaleOf(view.zoom)
	const after = scaleOf(next)

	return clampView(
		{
			centerX: view.centerX + anchor.dx / before - anchor.dx / after,
			centerY: view.centerY + anchor.dy / before - anchor.dy / after,
			zoom: next,
		},
		frame,
	)
}

export const zoomToNextWholeLevel = (
	view: MapView,
	direction: 1 | -1,
	anchor: OffsetFromCenter,
	frame: Frame,
): MapView =>
	zoomAround(
		view,
		direction === 1
			? Math.floor(view.zoom + WHOLE_ZOOM_TOLERANCE) + 1
			: Math.ceil(view.zoom - WHOLE_ZOOM_TOLERANCE) - 1,
		anchor,
		frame,
	)

export const interpolate = (from: MapView, to: MapView, t: number): MapView => ({
	centerX: from.centerX + (to.centerX - from.centerX) * t,
	centerY: from.centerY + (to.centerY - from.centerY) * t,
	zoom: from.zoom + (to.zoom - from.zoom) * t,
})

export const sameView = (a: MapView, b: MapView): boolean =>
	Math.abs(a.centerX - b.centerX) < 0.01 &&
	Math.abs(a.centerY - b.centerY) < 0.01 &&
	Math.abs(a.zoom - b.zoom) < 0.0001

/** The page's view, or null for the whole image fitted, before the map has measured the screen. */
export const viewStyle = (view: MapView | null, image: ImageSize, maxZoom: number): string =>
	view === null
		? `--map-x:${image.width / 2};--map-y:${image.height / 2};--map-scale:${fitScaleCss(image, maxZoom)};--map-w:${image.width};--map-h:${image.height}`
		: `--map-x:${view.centerX};--map-y:${view.centerY};--map-scale:${scaleOf(view.zoom)};--map-w:${image.width};--map-h:${image.height}`

export interface Offset {
	readonly x: number
	readonly y: number
}

/** Where the map's layers sit, from the middle of the screen. */
export const translateOf = (view: MapView): Offset => {
	const scale = scaleOf(view.zoom)

	return { x: -view.centerX * scale, y: -view.centerY * scale }
}

/** The same as a transform, `nudge` away, rounded to a step such as the size of a screen pixel. */
export const layerTranslate = (view: MapView, step: number, nudge: Offset): string => {
	const { x, y } = translateOf(view)
	const at = (value: number) => Math.round(value / step) * step

	return `translate(${at(x + nudge.x)}px, ${at(y + nudge.y)}px)`
}

/** How much of the viewport a fitted box fills, so its edges keep some room. */
const FIT_FILL = 0.5

/**
 * The view that shows a box of the image, in image pixels, as large as fits. A box with no size,
 * such as markers at one spot, zooms all the way in.
 */
export const fitBox = (box: Box, viewport: ImageSize, frame: Frame): MapView => {
	const width = box.maxX - box.minX
	const height = box.maxY - box.minY

	const scale = Math.min(
		width > 0 ? (viewport.width * FIT_FILL) / width : Number.POSITIVE_INFINITY,
		height > 0 ? (viewport.height * FIT_FILL) / height : Number.POSITIVE_INFINITY,
	)

	return clampView(
		{
			centerX: (box.minX + box.maxX) / 2,
			centerY: (box.minY + box.maxY) / 2,
			zoom: Number.isFinite(scale) ? Math.log2(scale) : frame.maxZoom,
		},
		frame,
	)
}
