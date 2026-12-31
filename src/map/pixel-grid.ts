import { markerScaleAt, scaleOf, translateOf, type ImageSize, type MapView } from "@/map/view"

/** How far something is drawn from its exact place, in CSS pixels. */
interface Nudge {
	x: number
	y: number
}

interface MarkerNudge extends Nudge {
	/** How far its scale is from the exact one. */
	shrink: number
	/** Its size on the page before it shrinks. */
	readonly width: number
	readonly height: number
}

const toStep = (value: number, step: number) => Math.round(value / step) * step - value

/**
 * Where the layers and markers are drawn in a zoom. At rest each is on whole pixels, up to half of
 * one from its exact place. Going there at once makes every marker hop its own way, so a zoom
 * starts from those places and moves to the next ones along with the map.
 */
export const pixelGridFor = (markers: HTMLElement, image: ImageSize) => {
	const layer: Nudge = { x: 0, y: 0 }
	let nudges = new WeakMap<HTMLElement, MarkerNudge>()

	const all = () => markers.querySelectorAll<HTMLElement>(":scope > [data-slot=map-marker]")

	const numberOf = (marker: HTMLElement, name: string) =>
		Number(marker.style.getPropertyValue(name))

	const exactScale = (marker: HTMLElement, scale: number) =>
		marker.dataset["kind"] === "marker" ? markerScaleAt(scale) : 1

	const nudgeOf = (marker: HTMLElement): MarkerNudge => {
		const known = nudges.get(marker)

		if (known !== undefined) return known
		const box = marker.getBoundingClientRect()

		// An icon's box is shrunk already, but has its shape, which needn't be square. A name never
		// shrinks.
		const size = numberOf(marker, "--size")
		const width = size > 0 ? size : box.width
		const height = size > 0 ? (size * box.height) / box.width : box.height

		const nudge = { x: 0, y: 0, shrink: 0, width, height }
		nudges.set(marker, nudge)

		return nudge
	}

	/**
	 * Moves everything a share of the way, from 0 to 1, to its whole pixels at a view. Returns the
	 * furthest anything had to go, in pixels.
	 */
	const approach = (view: MapView, step: number, share: number): number => {
		const scale = scaleOf(view.zoom)
		let furthest = 0

		const move = (nudge: Nudge, x: number, y: number) => {
			furthest = Math.max(furthest, Math.abs(x - nudge.x), Math.abs(y - nudge.y))
			nudge.x += (x - nudge.x) * share
			nudge.y += (y - nudge.y) * share
		}

		const { x, y } = translateOf(view)
		move(layer, toStep(x, step), toStep(y, step))

		for (const marker of all()) {
			const nudge = nudgeOf(marker)
			const { width, height } = nudge
			const exact = exactScale(marker, scale)
			const shrink = numberOf(marker, "--size") > 0 ? toStep(width * exact, step) / width : 0
			const shown = exact + shrink

			move(
				nudge,
				toStep(numberOf(marker, "--x") * image.width * scale - (width * shown) / 2, step),
				toStep(numberOf(marker, "--y") * image.height * scale - (height * shown) / 2, step),
			)
			furthest = Math.max(furthest, Math.abs(shrink - nudge.shrink) * width)
			nudge.shrink += (shrink - nudge.shrink) * share
		}

		return furthest
	}

	return {
		layer,
		approach,
		/** Puts everything on its whole pixels, where a zoom starts from. */
		rest: (view: MapView, step: number) => {
			nudges = new WeakMap()
			approach(view, step, 1)
		},
		/** Hands the markers to `map.css`, which puts them on whole pixels at their new size. */
		release: () => {
			for (const marker of all()) marker.style.removeProperty("transform")
		},
		/** Each marker by itself, as a variable they inherit restyles all of them and their icons. */
		draw: (scale: number) => {
			for (const marker of all()) {
				const nudge = nudgeOf(marker)
				const x = numberOf(marker, "--x") * image.width * scale + nudge.x
				const y = numberOf(marker, "--y") * image.height * scale + nudge.y
				marker.style.transform = `translate(${x}px, ${y}px) scale(${exactScale(marker, scale) + nudge.shrink}) translate(-50%, -50%)`
			}
		},
	}
}
